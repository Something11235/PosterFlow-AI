import assert from 'node:assert/strict';
import test from 'node:test';
import {taskPollDelay, waitForTaskPoll} from '../src/lib/taskPolling.js';

test('image polling uses six requests instead of fifteen during a full minute of processing', () => {
  const times = [];
  let elapsed = 0;
  for (let attempt = 0; elapsed < 60000; attempt++) {
    elapsed += taskPollDelay(attempt);
    if (elapsed <= 60000) times.push(elapsed);
  }
  assert.deepEqual(times, [4000, 8000, 16000, 24000, 39000, 54000]);
  assert.equal(taskPollDelay(10, 0), 0);
});

test('a hidden tab waits for visibility without losing the original deadline or abort signal', async t => {
  t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: 0});
  const page = new EventTarget();
  page.visibilityState = 'hidden';
  const saved = globalThis.document;
  globalThis.document = page;
  t.after(() => { globalThis.document = saved; });
  let resolved = false;
  const pending = waitForTaskPoll(4000, 10000).then(result => { resolved = result; });
  t.mock.timers.tick(6000);
  await Promise.resolve();
  assert.equal(resolved, false);
  page.visibilityState = 'visible';
  page.dispatchEvent(new Event('visibilitychange'));
  await pending;
  assert.equal(resolved, true);

  page.visibilityState = 'hidden';
  const deadline = waitForTaskPoll(4000, 9000);
  t.mock.timers.tick(3000);
  assert.equal(await deadline, false);
  const cancellation = new AbortController();
  const cancelled = waitForTaskPoll(4000, 20000, cancellation.signal);
  cancellation.abort();
  assert.equal(await cancelled, false);
});
