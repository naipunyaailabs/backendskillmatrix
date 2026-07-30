const WebSocket = require('ws');
const { EventEmitter } = require('events');

// ---------------------------------------------------------------------------
// Sarvam streaming Text-to-Speech (Bulbul) over WebSocket.
// The orchestrator calls `speak(text)` for each bot utterance and forwards the
// emitted audio frames to the candidate over socket.io. Emits:
//   'audio' (Buffer)   a chunk of synthesized PCM (linear16) audio
//   'done'             the current utterance finished synthesizing
//   'error' (err), 'close'
//
// `abort()` stops the current synthesis immediately — this is what barge-in
// calls when Sarvam STT reports START_SPEECH while the bot is talking.
//
// Auth: `api-subscription-key` header on the WS handshake.
//
// ⚠ VERIFY (spec Phase 0 / §6.4): the config/text message shapes, the inbound
// audio message shape (base64 under `data.audio`), the completion event name,
// and the output sample rate must be confirmed against the live Sarvam docs /
// official SDK. Parsing here is intentionally tolerant.
// ---------------------------------------------------------------------------

const SARVAM_WS_BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';

class SarvamTts extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.apiKey = opts.apiKey || process.env.SARVAM_API_KEY;
    this.model = opts.model || process.env.SARVAM_TTS_MODEL || 'bulbul:v2';
    // 'anushka' was the default here, but it is a bulbul:v2 speaker — bulbul:v3
    // rejects it outright (400 "not compatible with model bulbul:v3"), so any
    // deployment missing SARVAM_TTS_SPEAKER broke immediately. priya is valid on
    // v3 and is the speaker verified against live Sarvam.
    this.speaker = opts.speaker || process.env.SARVAM_TTS_SPEAKER || 'priya';
    this.language = opts.language || process.env.SARVAM_TTS_LANGUAGE || 'en-IN';
    this.sampleRate = opts.sampleRate || Number(process.env.SARVAM_TTS_SAMPLE_RATE) || 22050;
    this.ws = null;
    this.ready = false;
    this.aborted = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (!this.apiKey) return reject(new Error('SARVAM_API_KEY is not set'));

      const params = new URLSearchParams({
        model: this.model,
        send_completion_event: 'true',
      });
      const url = `${SARVAM_WS_BASE}/text-to-speech/ws?${params.toString()}`;

      this.ws = new WebSocket(url, {
        headers: { 'api-subscription-key': this.apiKey },
      });

      this.ws.on('open', () => {
        // Config message pins the voice + output format for this session.
        this._send({
          type: 'config',
          data: {
            target_language_code: this.language,
            speaker: this.speaker,
            speech_sample_rate: this.sampleRate,
            output_audio_codec: 'linear16',
            enable_preprocessing: true,
          },
        });
        this.ready = true;
        this.emit('open');
        resolve();
      });
      this.ws.on('message', (raw) => this._onMessage(raw));
      this.ws.on('error', (err) => {
        this.emit('error', err);
        if (!this.ready) reject(err);
      });
      this.ws.on('close', () => {
        this.ready = false;
        this.emit('close');
      });
    });
  }

  _onMessage(raw) {
    if (this.aborted) return;
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    // Audio payload: base64 (possibly WAV-headered) PCM under data.audio.
    const b64 = msg?.data?.audio || msg?.audio;
    if (b64) {
      try { this.emit('audio', Buffer.from(b64, 'base64')); } catch (_) { /* skip bad frame */ }
    }

    // Verified live (scripts/probe-sarvam.js): completion arrives as
    //   {"type":"event","data":{"event_type":"final"}}
    // The old check looked for type 'complete'/'completion'/'done'/'flush_complete',
    // none of which Sarvam sends — so 'done' never fired and every utterance sat
    // on the orchestrator's 25s guard timer before the next question was asked.
    const t = msg?.type || msg?.event;
    const eventType = msg?.data?.event_type;
    if (eventType === 'final' || t === 'complete' || t === 'completion' || t === 'done' || t === 'flush_complete') {
      this.emit('done');
    }
  }

  // Queue text for synthesis. Sarvam streams the audio back as it renders.
  speak(text) {
    if (!this.ready || this.aborted || !text) return;
    this._send({ type: 'text', data: { text } });
    // Force the server to flush/generate what has been buffered.
    this._send({ type: 'flush' });
  }

  // Barge-in / interruption: stop this utterance and drop any queued audio.
  abort() {
    this.aborted = true;
    try { this.ws && this.ws.close(); } catch (_) {}
    this.emit('aborted');
  }

  close() {
    try { this.ws && this.ws.close(); } catch (_) {}
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(obj)); } catch (err) { this.emit('error', err); }
    }
  }
}

module.exports = { SarvamTts };
