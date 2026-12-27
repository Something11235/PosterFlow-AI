import assert from 'node:assert/strict';
import test from 'node:test';
import { VIDEO_MODELS } from '../src/lib/studioCatalog.js';
import { estimatedVideoSeconds, needsVideoResult, videoClock, videoProgressAt, videoProgressPhase } from '../src/lib/videoProgress.js';

const job = { operation: 'generate', status: 'processing', provider_task_id: 'task',
  model: 'test', resolution: '720P', requested_duration: 5, created_at: '2026-01-01T00:00:00Z' };
const start = Date.parse(job.created_at);
const timeAt = (s, response = {progress: 50}) => videoProgressAt(job, videoProgressPhase(job, response), 120, start + s * 1000);

test('every video model has an estimate for platform and custom keys, including cold starts', () => {
  assert.ok(VIDEO_MODELS.length >= 16);
  for (const model of [...VIDEO_MODELS.map(row => row.id), 'new-model']) {
    for (const billing_mode of ['platform', 'own_key']) {
      const task = {...job, billing_mode, model};
      assert.equal(estimatedVideoSeconds(task, {[model]: {'720p:5': 77}}), 77);
      assert.equal(videoProgressPhase(task, {progress: 50}), 'running');
      assert.ok(estimatedVideoSeconds(task) > 0);
    }
  }
});

test('timing buckets use exact matches first, then duration, resolution and model', () => {
  const sample = { '720p:5': 65, '*:5': 77, '720p': 80, '*': 100, '720p:auto': 40 };
  const seconds = overrides => estimatedVideoSeconds({...job, ...overrides}, {test: sample});
  assert.equal(seconds(), 65);
  for (const requested_duration of [0, -1]) assert.equal(seconds({requested_duration}), 40);
  delete sample['720p:5'];
  assert.equal(seconds(), 77);
  delete sample['*:5'];
  assert.equal(seconds(), 80);
  delete sample['720p'];
  assert.equal(seconds(), 100);
  sample['*'] = -4;
  assert.equal(seconds(), estimatedVideoSeconds(job));
  assert.ok(seconds({requested_duration: 12}) > seconds());
  assert.ok(seconds({resolution: '4k'}) > seconds());
});

test('coarse provider values cannot freeze or reverse the estimate, even past ETA', () => {
  const values = [0, 5, 20, 45, 75, 110, 120, 180, 240, 900].map(s => timeAt(s).percent);
  for (let i = 1; i < values.length; i++) assert.ok(values[i] > values[i - 1]);
  assert.equal(values.at(-1), 99);
  assert.equal(timeAt(30, {progress: 10}).percent, timeAt(30).percent);
  assert.equal(timeAt(600).remaining, 0);
  assert.equal(timeAt(10).remaining, 110);
  assert.equal(timeAt(600).elapsed, 600);
});

test('clock uses the original job start after switching tasks or reloading', () => {
  const newer = {...job, created_at: start + 20000};
  assert.equal(videoProgressAt(newer, 'running', 120, start + 21000).elapsed, 1);
  assert.equal(timeAt(21).elapsed, 21);
  assert.equal(timeAt(-5).elapsed, 0);
  assert.equal(videoProgressAt({...job, created_at: 'bad'}, 'running', 120, start).percent, undefined);
  assert.equal(videoClock(119), '01:59');
  assert.equal(videoClock(3661), '1:01:01');
});

test('provider completion alone, payment delays and query errors never signal a playable video', () => {
  const done = {...job, status: 'completed', billing_status: 'settled', settled_at: start + 108000};
  const response = {progress: 100, videos: [{url: 'https://example.invalid/movie.mp4'}]};
  assert.equal(timeAt(2, response).percent, undefined);
  assert.equal(videoProgressPhase(job, response), 'retrieving');
  assert.equal(videoProgressPhase(job, {queryError: 'offline'}), 'retrying');
  assert.equal(videoProgressPhase(done, {videos: []}), 'retrieving');
  assert.equal(videoProgressPhase(done, {queryError: 'expired'}), 'retrying');
  for (const billing_status of ['awaiting_balance', 'awaiting_provider']) {
    assert.equal(videoProgressPhase({...done, billing_status}, response), 'settling');
  }
  for (const billing_status of ['settled', 'not_applicable']) {
    const phase = videoProgressPhase({...done, billing_status}, response);
    assert.equal(phase, 'ready');
    assert.deepEqual(videoProgressAt(done, phase, 120, start + 150000), {percent: 100, elapsed: 108});
  }
});

test('external completion retrieves the original job once, without a retry loop', () => {
  const done = {...job, status: 'completed', billing_status: 'settled'};
  assert.equal(needsVideoResult(job, undefined), true);
  assert.equal(needsVideoResult(job, {progress: 50}), false);
  assert.equal(needsVideoResult(done, {progress: 50}), true);
  assert.equal(needsVideoResult(done, {checkedDelivery: true, queryError: 'failed'}), false);
  assert.equal(needsVideoResult(done, {checkedDelivery: true, warning: 'no file'}), false);
  assert.equal(needsVideoResult(done, {videos: [{url: '/file.mp4'}]}), false);
});

test('no timer for unaccepted, unknown, failed, or review tasks', () => {
  for (const status of ['submitting','unknown','submission_unknown','not_submitted','failed']) {
    assert.equal(videoProgressPhase({...job, status}), null);
  }
  assert.equal(videoProgressPhase({...job, operation: 'asset_review'}), null);
  assert.equal(videoProgressPhase({...job, provider_task_id: null}), null);
})
