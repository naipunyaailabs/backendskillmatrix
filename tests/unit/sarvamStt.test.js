const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SarvamStt, buildAudioFrame, buildSttUrl } = require('../../services/sarvamSttService');

// These assertions encode the Sarvam wire contract captured live via
// scripts/probe-sarvam-shapes2.js. Do not "simplify" them without re-probing —
// the previous shape was written from assumption and the API rejected every
// frame with "'audio' must not be None", which silently killed the interview.

// --- outbound: the audio frame ---

test('audio is a TOP-LEVEL object — nesting it under data is rejected by Sarvam', () => {
  const frame = buildAudioFrame('QUJD', 16000);

  assert.ok(frame.audio, 'frame.audio must exist at the top level');
  assert.equal(typeof frame.audio, 'object', 'audio must be an object, not a base64 string');
  assert.equal(frame.audio.data, 'QUJD');
  assert.equal(frame.audio.encoding, 'audio/wav');
  assert.equal(frame.audio.sample_rate, 16000);
});

test('the rejected legacy shape is not reintroduced', () => {
  const frame = buildAudioFrame('QUJD', 16000);
  // Legacy was {type:'audio', data:{audio:'<b64 string>'}} — Sarvam answered
  // "Invalid request: 'audio' must not be None." and closed the socket.
  assert.equal(typeof frame.data?.audio, 'undefined', 'must not nest audio under data');
  assert.notEqual(typeof frame.audio, 'string', 'audio must not be a bare base64 string');
});

test('the sample rate travels with every frame', () => {
  assert.equal(buildAudioFrame('x', 8000).audio.sample_rate, 8000);
});

// --- outbound: the URL ---

test('vad_signals is requested — without it Sarvam returns nothing at all', () => {
  const url = buildSttUrl({ base: 'wss://api.sarvam.ai', model: 'saarika:v2.5', language: 'en-IN' });
  assert.match(url, /vad_signals=true/, 'no VAD means no END_SPEECH, so a turn never completes');
});

test('the URL carries the model and language', () => {
  const url = buildSttUrl({ base: 'wss://api.sarvam.ai', model: 'saarika:v2.5', language: 'en-IN' });
  assert.match(url, /model=saarika%3Av2\.5/);
  assert.match(url, /language_code=en-IN/);
  assert.ok(url.startsWith('wss://api.sarvam.ai/speech-to-text/ws?'));
});

// --- inbound: parsing the frames Sarvam actually sends ---

const collect = (raw) => {
  const stt = new SarvamStt({ apiKey: 'test' });
  const seen = [];
  for (const ev of ['partial', 'final', 'speech-start', 'speech-end']) {
    stt.on(ev, (payload) => seen.push([ev, payload]));
  }
  stt._onMessage(Buffer.from(JSON.stringify(raw)));
  return seen;
};

test('a START_SPEECH events frame drives barge-in', () => {
  const seen = collect({ type: 'events', data: { signal_type: 'START_SPEECH', occured_at: 1 } });
  assert.deepEqual(seen.map((s) => s[0]), ['speech-start']);
});

test('an END_SPEECH events frame ends the candidate turn', () => {
  const seen = collect({ type: 'events', data: { signal_type: 'END_SPEECH', occured_at: 1 } });
  assert.deepEqual(seen.map((s) => s[0]), ['speech-end']);
});

test('a data frame yields the transcript that becomes the on-screen caption', () => {
  const seen = collect({
    type: 'data',
    data: { transcript: 'Tell me about your recent project.', language_code: 'en-IN' },
  });

  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], 'final');
  assert.equal(seen[0][1].text, 'Tell me about your recent project.');
  assert.equal(seen[0][1].language, 'en-IN');
});

test('an empty transcript emits nothing rather than blanking the caption', () => {
  assert.deepEqual(collect({ type: 'data', data: { transcript: '' } }), []);
});

test('a malformed frame is ignored, not thrown', () => {
  const stt = new SarvamStt({ apiKey: 'test' });
  assert.doesNotThrow(() => stt._onMessage(Buffer.from('not json')));
});
