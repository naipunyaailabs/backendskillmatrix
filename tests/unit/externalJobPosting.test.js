const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// Stub axios so no request can leave the test process. Every call is recorded so
// we can assert the *absence* of network traffic, which is the whole point here.
const axiosCalls = [];
let axiosImpl = async () => ({ data: { success: true } });
const fakeAxios = { post: async (...args) => { axiosCalls.push(args); return axiosImpl(...args); } };

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'axios') return fakeAxios;
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return {};
  if (request.includes('interviewService')) return { uploadToS3: async () => {} };
  return origLoad(request, parent, isMain);
};
const svc = require('../../services/externalJobPostingService');
Module._load = origLoad;

const HOSTED = 'https://app.skillmatrix.local/jobs/abc123';
const CHANNELS = ['naukri', 'linkedin', 'indeed'];

const clearBoardEnv = () => {
  for (const c of CHANNELS) {
    delete process.env[`JOB_BOARD_${c.toUpperCase()}_API_URL`];
    delete process.env[`JOB_BOARD_${c.toUpperCase()}_API_KEY`];
  }
};

beforeEach(() => {
  axiosCalls.length = 0;
  axiosImpl = async () => ({ data: { success: true } });
  clearBoardEnv();
});

// --- The honesty invariant. With no board API configured, nothing is posted. ---

test('with no board API configured, no channel is ever reported as live', async () => {
  const results = await Promise.all(
    CHANNELS.map((c) => svc.postToExternalChannel(c, { title: 'Senior Engineer' }, HOSTED))
  );

  assert.ok(results.every((r) => r.live === false), 'no channel may claim live');
  assert.ok(results.every((r) => r.status === 'shared'), 'every channel is share-only');
});

test('with no board API configured, no HTTP request is made to any board', async () => {
  await Promise.all(CHANNELS.map((c) => svc.postToExternalChannel(c, { title: 'X' }, HOSTED)));
  assert.equal(axiosCalls.length, 0);
});

test('a share-only result carries no board reference — a fabricated id reads as a real job posting', async () => {
  for (const channel of CHANNELS) {
    const result = await svc.postToExternalChannel(channel, { title: 'Senior Engineer' }, HOSTED);
    assert.equal(result.reference, '', `${channel} must not invent a board reference`);
  }
});

test('no share URL ever points at a board domain we did not post to', async () => {
  for (const channel of CHANNELS) {
    const { url, shareUrl } = await svc.postToExternalChannel(channel, { title: 'X' }, HOSTED);
    for (const candidate of [url, shareUrl]) {
      assert.ok(!/naukri\.com|indeed\.com/.test(candidate), `${channel}: ${candidate} implies a board listing`);
    }
  }
});

test('naukri and indeed share the hosted listing verbatim', () => {
  assert.equal(svc.buildShareUrl('naukri', HOSTED), HOSTED);
  assert.equal(svc.buildShareUrl('indeed', HOSTED), HOSTED);
});

test('linkedin gets a share-intent URL wrapping the hosted listing', () => {
  const url = svc.buildShareUrl('linkedin', HOSTED);
  assert.ok(url.startsWith('https://www.linkedin.com/sharing/share-offsite/?url='));
  assert.ok(url.includes(encodeURIComponent(HOSTED)));
});

// --- The adapter hook must keep working, so real posting stays a config change. ---

test('a configured board API is actually called, and reports posted + live', async () => {
  process.env.JOB_BOARD_NAUKRI_API_URL = 'https://board.example/post';
  axiosImpl = async () => ({ data: { success: true, reference: 'REAL-1', url: 'https://board.example/j/1' } });

  const result = await svc.postToExternalChannel('naukri', { title: 'X' }, HOSTED);

  assert.equal(axiosCalls.length, 1);
  assert.equal(result.status, 'posted');
  assert.equal(result.live, true);
  assert.equal(result.reference, 'REAL-1');
  assert.equal(result.url, 'https://board.example/j/1');
});

test('a configured board still gets a generated reference when it returns none', async () => {
  process.env.JOB_BOARD_NAUKRI_API_URL = 'https://board.example/post';
  axiosImpl = async () => ({ data: { success: true } });

  const result = await svc.postToExternalChannel('naukri', { title: 'Senior Engineer' }, HOSTED);
  assert.ok(result.reference.length > 0, 'the live path needs an idempotency key');
});

test('a board API failure is reported as failed, not silently downgraded to shared', async () => {
  process.env.JOB_BOARD_NAUKRI_API_URL = 'https://board.example/post';
  axiosImpl = async () => { throw new Error('board exploded'); };

  const result = await svc.postToExternalChannel('naukri', { title: 'X' }, HOSTED);

  assert.equal(result.status, 'failed');
  assert.match(result.error, /board exploded/);
});

// --- Plan/merge helpers ---

test('applying an empty result never upgrades a channel to live', () => {
  const [step] = svc.buildExternalPostingPlan({ channels: ['naukri'], title: 'X' }, {}, HOSTED);
  const merged = svc.applyChannelPostingResult(step, {});

  assert.equal(merged.live, false);
  assert.equal(merged.status, 'failed', 'an empty result is a failure, not a success');
});

test('unknown channel names are dropped rather than posted blindly', () => {
  const plan = svc.buildExternalPostingPlan({ channels: ['naukri', 'monster', ''], title: 'X' }, {}, HOSTED);
  assert.deepEqual(plan.map((s) => s.name), ['naukri']);
});

test('an empty channel list produces no plan steps', () => {
  assert.deepEqual(svc.buildExternalPostingPlan({ channels: [], title: 'X' }, {}, HOSTED), []);
});

test('postExternalChannels returns one result per requested channel, in order', async () => {
  const results = await svc.postExternalChannels(['linkedin', 'naukri'], { title: 'X' }, HOSTED);
  assert.deepEqual(results.map((r) => r.name), ['linkedin', 'naukri']);
  assert.ok(results.every((r) => r.live === false));
});
