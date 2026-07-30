const WebSocket = require('ws');
const { EventEmitter } = require('events');

// ---------------------------------------------------------------------------
// Sarvam streaming Speech-to-Text (Saarika / Saaras) over WebSocket.
// One instance per live interview session. The orchestrator feeds it the
// candidate's mic audio (PCM16 mono 16 kHz) and listens for:
//   'partial'      { text, language }   interim transcript (live captions)
//   'final'        { text, language }   finalized utterance transcript
//   'speech-start'                      VAD START_SPEECH  → drives barge-in
//   'speech-end'                        VAD END_SPEECH    → end of candidate turn
//   'error' (err), 'close'
//
// Auth: Sarvam expects the key in the `api-subscription-key` header on the WS
// handshake (browser WebSocket can't set headers — this is why the backend, via
// the `ws` package, owns the Sarvam connection, not the client).
//
// WIRE CONTRACT — verified live on 2026-07-29 via scripts/probe-sarvam-shapes2.js.
// Outbound audio frame:
//   {"audio":{"data":"<base64 pcm16>","encoding":"audio/wav","sample_rate":16000}}
// Inbound:
//   {"type":"events","data":{"signal_type":"START_SPEECH"|"END_SPEECH",...}}
//   {"type":"data","data":{"transcript":"...","language_code":"en-IN",...}}
//
// Two things are non-obvious and were previously wrong:
//   1. `audio` must be a TOP-LEVEL object. Sending {type:'audio',data:{audio:'<b64>'}}
//      makes Sarvam answer "Invalid request: 'audio' must not be None." and close
//      the socket — which showed up only as "[Interview][STT] closed mid-session".
//   2. `vad_signals=true` is REQUIRED on the URL. Without it the server accepts
//      audio and returns NOTHING — no transcripts and no VAD — so captions stay
//      blank and the turn never ends.
// ---------------------------------------------------------------------------

const SARVAM_WS_BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';

// One frame of candidate audio, in the shape Sarvam accepts.
function buildAudioFrame(base64Audio, sampleRate) {
  return {
    audio: {
      data: base64Audio,
      encoding: 'audio/wav',
      sample_rate: sampleRate,
    },
  };
}

function buildSttUrl({ base = SARVAM_WS_BASE, model, language }) {
  const params = new URLSearchParams({
    model,
    language_code: language,
    // Required — see note above.
    vad_signals: 'true',
  });
  return `${base}/speech-to-text/ws?${params.toString()}`;
}

class SarvamStt extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.apiKey = opts.apiKey || process.env.SARVAM_API_KEY;
    this.model = opts.model || process.env.SARVAM_STT_MODEL || 'saarika:v2.5';
    this.language = opts.language || process.env.SARVAM_STT_LANGUAGE || 'en-IN';
    this.sampleRate = opts.sampleRate || 16000;
    this.ws = null;
    this.ready = false;
    this.closed = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (!this.apiKey) return reject(new Error('SARVAM_API_KEY is not set'));

      const url = buildSttUrl({ model: this.model, language: this.language });

      this.ws = new WebSocket(url, {
        headers: { 'api-subscription-key': this.apiKey },
      });

      this.ws.on('open', () => {
        this.ready = true;
        this.emit('open');
        resolve();
      });
      this.ws.on('message', (raw) => this._onMessage(raw));
      this.ws.on('error', (err) => {
        this.emit('error', err);
        if (!this.ready) reject(err);
      });
      // Surface the close code/reason. These were previously discarded, which is
      // why a hard protocol rejection looked like a generic "closed mid-session".
      this.ws.on('close', (code, reason) => {
        this.ready = false;
        this.closed = true;
        this.emit('close', { code, reason: reason?.toString() || '' });
      });
    });
  }

  _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    const type = msg?.type;

    // VAD signals — the single source of truth for turn-taking + barge-in.
    if (type === 'events' || type === 'event') {
      const sig = msg?.data?.signal_type || msg?.signal_type;
      if (sig === 'START_SPEECH') this.emit('speech-start');
      else if (sig === 'END_SPEECH') this.emit('speech-end');
      return;
    }

    // Transcript payloads.
    if (type === 'data' || msg?.transcript !== undefined) {
      const d = msg?.data || msg;
      const text = d?.transcript ?? d?.text ?? '';
      const language = d?.language_code || d?.language || this.language;
      // Sarvam `data` messages are finals; treat an explicit is_final:false as interim.
      const isFinal = d?.is_final === undefined ? true : Boolean(d.is_final);
      if (!text) return;
      if (isFinal) this.emit('final', { text, language });
      else this.emit('partial', { text, language });
    }
  }

  // Feed one chunk of candidate audio. Expects a PCM16 mono 16 kHz Buffer.
  sendAudio(pcmBuffer) {
    if (!this.ready || this.closed) return;
    const base64 = Buffer.isBuffer(pcmBuffer) ? pcmBuffer.toString('base64') : pcmBuffer;
    this._send(buildAudioFrame(base64, this.sampleRate));
  }

  close() {
    this.closed = true;
    try { this.ws && this.ws.close(); } catch (_) {}
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify(obj)); } catch (err) { this.emit('error', err); }
    }
  }
}

module.exports = { SarvamStt, buildAudioFrame, buildSttUrl };
